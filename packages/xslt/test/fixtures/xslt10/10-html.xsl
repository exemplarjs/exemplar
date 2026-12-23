<?xml version="1.0"?>
<!-- HTML output: a DOCTYPE, empty elements, attributes written as HTML writes them, and text left unescaped in a script. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="html" doctype-public="-//W3C//DTD HTML 4.01//EN"
      doctype-system="http://www.w3.org/TR/html4/strict.dtd" indent="no" encoding="UTF-8"/>
  <xsl:template match="/catalog">
    <html>
      <head>
        <title>Catalog</title>
        <script>if (1 &lt; 2 &amp;&amp; true) { done(); }</script>
      </head>
      <body>
        <form action="buy?list=all&amp;sort=asc">
          <select name="book">
            <xsl:for-each select="book">
              <option value="{@id}">
                <xsl:if test="position() = 1"><xsl:attribute name="selected">selected</xsl:attribute></xsl:if>
                <xsl:value-of select="dc:title"/>
              </option>
            </xsl:for-each>
          </select>
          <br/>
          <input type="checkbox" checked="checked" name="gift"/>
        </form>
        <p>Prices &amp; more &#169; <xsl:value-of select="book[3]/dc:title"/></p>
        <hr/>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
