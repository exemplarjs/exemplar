<?xml version="1.0"?>
<!-- Namespaces: names of nodes in a namespace, excluded prefixes, and xsl:namespace-alias to write a stylesheet. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:out="urn:make-xslt"
    xmlns:keep="urn:keep" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:namespace-alias stylesheet-prefix="out" result-prefix="xsl"/>
  <xsl:template match="/catalog">
    <out:stylesheet version="1.0">
      <out:template match="/">
        <xsl:for-each select="book[1]/*">
          <name local="{local-name()}" qualified="{name()}" uri="{namespace-uri()}"/>
        </xsl:for-each>
        <keep:note/>
        <out:value-of select="'{{braces}}'"/>
      </out:template>
    </out:stylesheet>
  </xsl:template>
</xsl:stylesheet>
